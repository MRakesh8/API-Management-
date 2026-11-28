import { useEffect, useState } from 'react';
import {
  Activity,
  BarChart3,
  BookOpen,
  Compass,
  Cpu,
  FolderKanban,
  LayoutDashboard,
  LogOut,
  Menu,
  Play,
  Plus,
  Search,
  Settings,
  Shield,
  Sliders,
  Sparkles,
  Terminal,
  X,
} from 'lucide-react';
import { Link, NavLink, Outlet, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useUiMode } from '../context/UiModeContext';
import { GoogleLoginModal } from './GoogleLoginModal';

export function Layout() {
  const { authenticated, user, openAuthModal, requireAuthOrNavigate, logout, refreshAuth } =
    useAuth();
  const { isSimple, isAdvanced, setMode } = useUiMode();
  const navigate = useNavigate();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [searchPaletteOpen, setSearchPaletteOpen] = useState(false);

  // Global ⌘K / Ctrl+K keyboard shortcut for command palette
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === 'k') {
        e.preventDefault();
        setSearchPaletteOpen((prev) => !prev);
      } else if (e.key === 'Escape') {
        setSearchPaletteOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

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
    `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium tracking-tight transition-all duration-150 ${
      isActive
        ? 'bg-[#5B6E58]/30 text-[#E9EAD4] font-semibold border border-[#5B6E58]/40 shadow-[inset_0_1px_0_rgba(233,234,212,0.1)]'
        : 'text-slate-400 hover:bg-slate-800/60 hover:text-slate-200 border border-transparent'
    }`;

  const quickJump = (path: string) => {
    setSearchPaletteOpen(false);
    navigate(path);
  };

  return (
    <div className="min-h-screen bg-[#121815] text-slate-100 flex flex-col font-sans">
      {/* Top Ambient Infrastructure Status Bar */}
      <div className="border-b border-white/[0.05] bg-[#18201b]/90 px-4 py-1 text-[11px] text-slate-400 backdrop-blur-md">
        <div className="mx-auto flex w-full max-w-screen-2xl items-center justify-between">
          <div className="flex items-center gap-2">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-60" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            <span className="font-mono text-slate-300">NOVA Gateway Edge v2.4</span>
            <span className="text-slate-600 hidden sm:inline">&bull;</span>
            <span className="hidden sm:inline text-slate-400">Zero-Secret Vault &bull; Sub-ms Dynamic Routing</span>
          </div>
          <div className="flex items-center gap-3 font-mono text-[11px]">
            <span className="text-emerald-400 hidden md:inline">99.995% SLA</span>
            <span className="text-slate-600 hidden md:inline">&bull;</span>
            <Link
              to="/status"
              className="text-slate-400 hover:text-cyan-300 transition-colors flex items-center gap-1"
            >
              <Activity className="h-3 w-3 text-cyan-400" />
              System Status
            </Link>
          </div>
        </div>
      </div>

      {/* Main Navigation Header */}
      <header className="sticky top-0 z-40 border-b border-white/[0.07] bg-[#161d19]/90 backdrop-blur-xl">
        <div className="mx-auto flex w-full max-w-screen-2xl items-center justify-between gap-4 px-4 py-3 sm:px-6 lg:px-8">
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setMobileMenuOpen((v) => !v)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              className="rounded-lg border border-white/[0.08] p-2 text-slate-400 hover:bg-slate-800/60 md:hidden"
            >
              {mobileMenuOpen ? <X className="h-4 w-4" /> : <Menu className="h-4 w-4" />}
            </button>

            {/* Brand Logo */}
            <Link to="/" className="group flex items-center gap-2.5 text-white">
              <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-gradient-to-br from-cyan-500/20 to-indigo-600/30 border border-cyan-500/30 text-cyan-400 shadow-[0_0_15px_rgba(91, 110, 88,0.15)] transition-transform group-hover:scale-105">
                <Cpu className="h-4 w-4" />
              </div>
              <div className="flex items-center gap-1.5">
                <span className="text-base font-bold tracking-tight text-white">NOVA</span>
                <span className="rounded border border-cyan-500/30 bg-cyan-500/10 px-1.5 py-0.5 text-[10px] font-mono font-semibold uppercase tracking-wider text-cyan-300">
                  AI HUB
                </span>
              </div>
            </Link>

            {/* Desktop Navigation Links */}
            <nav className="hidden items-center gap-1 md:flex">
              {authenticated ? (
                <>
                  <NavLink to="/overview" className={navLinkClass}>
                    <LayoutDashboard className="h-3.5 w-3.5" />
                    Overview
                  </NavLink>
                  <NavLink to="/playground" className={navLinkClass}>
                    <Play className="h-3.5 w-3.5" />
                    Playground
                  </NavLink>
                  <NavLink to="/requests" className={navLinkClass}>
                    <Terminal className="h-3.5 w-3.5" />
                    Requests
                  </NavLink>
                  <NavLink to="/usage" className={navLinkClass}>
                    <BarChart3 className="h-3.5 w-3.5" />
                    Usage
                  </NavLink>
                  <NavLink to="/projects" className={navLinkClass}>
                    <FolderKanban className="h-3.5 w-3.5" />
                    Projects
                  </NavLink>
                  <NavLink to="/docs" className={navLinkClass}>
                    <BookOpen className="h-3.5 w-3.5" />
                    Docs
                  </NavLink>
                </>
              ) : (
                <>
                  <NavLink to="/explore" className={navLinkClass}>
                    <Compass className="h-3.5 w-3.5" />
                    Public Dashboard
                  </NavLink>
                  <NavLink to="/docs" className={navLinkClass}>
                    <BookOpen className="h-3.5 w-3.5" />
                    Docs
                  </NavLink>
                  <NavLink to="/status" className={navLinkClass}>
                    <Activity className="h-3.5 w-3.5" />
                    Status
                  </NavLink>
                  <NavLink to="/projects" className={navLinkClass}>
                    <FolderKanban className="h-3.5 w-3.5" />
                    Projects
                  </NavLink>
                </>
              )}
            </nav>
          </div>

          <div className="flex items-center gap-2.5">
            {/* Quick ⌘K Search trigger */}
            <button
              type="button"
              onClick={() => setSearchPaletteOpen(true)}
              className="hidden lg:flex items-center gap-2 rounded-lg border border-white/[0.08] bg-slate-900/50 px-2.5 py-1.5 text-xs text-slate-400 hover:border-slate-700 hover:text-slate-200 transition"
              title="Quick Jump (⌘K / Ctrl+K)"
            >
              <Search className="h-3.5 w-3.5 text-slate-500" />
              <span>Search or jump to...</span>
              <kbd className="kbd-badge">⌘K</kbd>
            </button>

            {authenticated && (
              <div className="hidden sm:flex items-center rounded-lg border border-white/[0.08] bg-[#18201b] p-0.5 text-xs font-medium">
                <button
                  type="button"
                  onClick={() => setMode('simple')}
                  data-testid="mode-toggle-simple"
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all ${
                    isSimple
                      ? 'bg-cyan-500/20 text-cyan-300 font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Simple Mode: Guided 4-step workflow, hidden routing complexity"
                >
                  <Sparkles className="h-3 w-3" />
                  Simple
                </button>
                <button
                  type="button"
                  onClick={() => setMode('advanced')}
                  data-testid="mode-toggle-advanced"
                  className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 transition-all ${
                    isAdvanced
                      ? 'bg-indigo-500/20 text-indigo-300 font-semibold shadow-sm'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                  title="Advanced Mode: Exposes API Groups, priority pools, weights, and detailed routing"
                >
                  <Sliders className="h-3 w-3" />
                  Advanced
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={handleCreateProjectClick}
              data-testid="nav-create-project-btn"
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#5B6E58] px-3 py-1.5 text-xs font-semibold text-[#E9EAD4] transition hover:bg-[#6b8268] border border-[#8A9A83]/30 shadow-[0_0_12px_rgba(91,110,88,0.35)] active:scale-[0.98]"
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">New Project</span>
              <span className="sm:hidden">New</span>
            </button>

            {authenticated && user ? (
              <div className="flex items-center gap-1.5">
                <Link
                  to="/settings"
                  className="inline-flex items-center gap-2 rounded-lg border border-white/[0.08] bg-slate-900/60 px-2.5 py-1.5 text-xs text-slate-300 hover:border-slate-700 hover:text-white transition"
                  title="Account Settings"
                >
                  {user.avatarUrl ? (
                    <img
                      src={user.avatarUrl}
                      alt={user.displayName}
                      className="h-4 w-4 rounded-full ring-1 ring-white/10"
                    />
                  ) : (
                    <Settings className="h-3.5 w-3.5 text-slate-400" />
                  )}
                  <span className="hidden max-w-[110px] truncate sm:inline font-medium">
                    {user.displayName}
                  </span>
                </Link>
                <button
                  type="button"
                  onClick={() => void handleLogout()}
                  title="Sign out"
                  data-testid="logout-btn"
                  className="rounded-lg border border-white/[0.08] p-1.5 text-slate-400 hover:bg-slate-800/60 hover:text-rose-300 transition"
                >
                  <LogOut className="h-3.5 w-3.5" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => openAuthModal({ returnTo: '/projects', actionLabel: 'sign in to NOVA' })}
                data-testid="nav-signin-btn"
                className="rounded-lg border border-white/[0.1] bg-white/[0.03] px-3 py-1.5 text-xs font-medium text-slate-200 transition hover:bg-white/[0.08] hover:border-white/[0.2]"
              >
                Sign in
              </button>
            )}
          </div>
        </div>

        {/* Mobile Navigation Drawer */}
        {mobileMenuOpen && (
          <nav className="flex flex-col gap-1 border-t border-white/[0.08] bg-[#18201b] px-4 py-3 md:hidden">
            {authenticated ? (
              <>
                <NavLink to="/overview" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
                  <LayoutDashboard className="h-4 w-4" />
                  Overview
                </NavLink>
                <NavLink to="/playground" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
                  <Play className="h-4 w-4" />
                  Playground
                </NavLink>
                <NavLink to="/requests" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
                  <Terminal className="h-4 w-4" />
                  Requests
                </NavLink>
                <NavLink to="/usage" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
                  <BarChart3 className="h-4 w-4" />
                  Usage
                </NavLink>
                <NavLink to="/projects" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
                  <FolderKanban className="h-4 w-4" />
                  My Projects
                </NavLink>
                <NavLink to="/docs" onClick={() => setMobileMenuOpen(false)} className={navLinkClass}>
                  <BookOpen className="h-4 w-4" />
                  API Docs
                </NavLink>
                <div className="mt-2 flex items-center justify-between rounded-lg border border-white/[0.08] bg-slate-900/60 p-2 text-xs">
                  <span className="text-slate-400">Dashboard Mode:</span>
                  <div className="flex gap-1">
                    <button
                      type="button"
                      onClick={() => setMode('simple')}
                      className={`px-2 py-1 rounded-md ${isSimple ? 'bg-cyan-500/20 text-cyan-300 font-bold' : 'text-slate-400'}`}
                    >
                      Simple
                    </button>
                    <button
                      type="button"
                      onClick={() => setMode('advanced')}
                      className={`px-2 py-1 rounded-md ${isAdvanced ? 'bg-indigo-500/20 text-indigo-300 font-bold' : 'text-slate-400'}`}
                    >
                      Advanced
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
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
              </>
            )}
          </nav>
        )}
      </header>

      {/* Main App Content Viewport */}
      <main className="mx-auto w-full max-w-screen-2xl flex-1 px-4 py-6 sm:px-6 lg:px-8">
        <Outlet />
      </main>

      {/* Modern Developer-Centric Footer */}
      <footer className="mt-auto border-t border-white/[0.07] bg-[#0e1411] text-slate-400">
        <div className="mx-auto w-full max-w-screen-2xl px-4 py-12 sm:px-6 lg:px-8">
          <div className="grid grid-cols-2 gap-8 md:grid-cols-4 lg:grid-cols-5">
            <div className="col-span-2">
              <div className="flex items-center gap-2">
                <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-cyan-500/20 border border-cyan-500/30 text-cyan-400">
                  <Cpu className="h-4 w-4" />
                </div>
                <span className="text-base font-bold text-white tracking-tight">NOVA AI API HUB</span>
              </div>
              <p className="mt-3 max-w-sm text-xs leading-relaxed text-slate-400">
                High-availability AI Gateway engineered for production systems. Multi-provider load
                balancing, zero-secret envelope encryption, and instantaneous automated failover.
              </p>
              <div className="mt-4 flex items-center gap-2 text-xs font-mono text-slate-500">
                <span className="h-2 w-2 rounded-full bg-emerald-500" />
                <span>All gateway nodes operational &bull; v2.4.2</span>
              </div>
            </div>

            <div>
              <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-300">
                Product
              </h3>
              <ul className="mt-3 space-y-2 text-xs">
                <li>
                  <Link to="/playground" className="hover:text-cyan-300 transition-colors">
                    Interactive Playground
                  </Link>
                </li>
                <li>
                  <Link to="/requests" className="hover:text-cyan-300 transition-colors">
                    Gateway Telemetry
                  </Link>
                </li>
                <li>
                  <Link to="/usage" className="hover:text-cyan-300 transition-colors">
                    Token Accounting
                  </Link>
                </li>
                <li>
                  <Link to="/projects" className="hover:text-cyan-300 transition-colors">
                    Project Management
                  </Link>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-300">
                Developers
              </h3>
              <ul className="mt-3 space-y-2 text-xs">
                <li>
                  <Link to="/docs" className="hover:text-cyan-300 transition-colors">
                    API Documentation
                  </Link>
                </li>
                <li>
                  <Link to="/explore" className="hover:text-cyan-300 transition-colors">
                    Public Dashboard
                  </Link>
                </li>
                <li>
                  <Link to="/status" className="hover:text-cyan-300 transition-colors">
                    Platform Status
                  </Link>
                </li>
                <li>
                  <span className="text-slate-600">OpenAI &amp; Gemini Native SDKs</span>
                </li>
              </ul>
            </div>

            <div>
              <h3 className="text-xs font-mono font-semibold uppercase tracking-wider text-slate-300">
                Security &amp; Arch
              </h3>
              <ul className="mt-3 space-y-2 text-xs">
                <li className="flex items-center gap-1.5 text-slate-400">
                  <Shield className="h-3 w-3 text-emerald-400" />
                  AES-256-GCM Envelope
                </li>
                <li className="text-slate-500">Zero Secret Exposure</li>
                <li className="text-slate-500">Circuit Breaker Protection</li>
                <li className="text-slate-500">Isolated Tenant Keyrings</li>
              </ul>
            </div>
          </div>

          <div className="mt-10 border-t border-white/[0.05] pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-slate-500">
            <div>
              &copy; {new Date().getFullYear()} NOVA AI API HUB. Designed for resilient AI workloads.
            </div>
            <div className="flex items-center gap-4 font-mono text-[11px]">
              <span className="text-slate-500">PostgreSQL RLS</span>
              <span>&bull;</span>
              <span className="text-slate-500">Redis 7 Cluster</span>
              <span>&bull;</span>
              <span className="text-slate-500">Node 20+ Runtime</span>
            </div>
          </div>
        </div>
      </footer>

      {/* ⌘K Command Palette Modal */}
      {searchPaletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 px-4 bg-black/70 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-white/[0.12] bg-[#18201b] shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-150">
            <div className="flex items-center border-b border-white/[0.08] px-4 py-3">
              <Search className="h-4 w-4 text-slate-400 mr-2" />
              <input
                type="text"
                autoFocus
                placeholder="Jump to page or tool... (Playground, Docs, Projects, Status)"
                className="w-full bg-transparent text-sm text-white placeholder-slate-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchPaletteOpen(false)}
                className="text-slate-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-2 space-y-1 text-xs">
              <button
                type="button"
                onClick={() => quickJump('/playground')}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800/60 hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Play className="h-3.5 w-3.5 text-cyan-400" />
                  Interactive Playground
                </span>
                <span className="font-mono text-slate-500 text-[10px]">Jump</span>
              </button>
              <button
                type="button"
                onClick={() => quickJump('/projects')}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800/60 hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <FolderKanban className="h-3.5 w-3.5 text-indigo-400" />
                  My Projects &amp; Keys
                </span>
                <span className="font-mono text-slate-500 text-[10px]">Jump</span>
              </button>
              <button
                type="button"
                onClick={() => quickJump('/requests')}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800/60 hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Terminal className="h-3.5 w-3.5 text-emerald-400" />
                  Gateway Request Logs
                </span>
                <span className="font-mono text-slate-500 text-[10px]">Jump</span>
              </button>
              <button
                type="button"
                onClick={() => quickJump('/docs')}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800/60 hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <BookOpen className="h-3.5 w-3.5 text-amber-400" />
                  API Documentation &amp; SDKs
                </span>
                <span className="font-mono text-slate-500 text-[10px]">Jump</span>
              </button>
              <button
                type="button"
                onClick={() => quickJump('/status')}
                className="flex w-full items-center justify-between rounded-lg px-3 py-2 text-slate-300 hover:bg-slate-800/60 hover:text-white text-left"
              >
                <span className="flex items-center gap-2">
                  <Activity className="h-3.5 w-3.5 text-rose-400" />
                  Platform Health Status
                </span>
                <span className="font-mono text-slate-500 text-[10px]">Jump</span>
              </button>
            </div>
            <div className="border-t border-white/[0.06] bg-[#121815] px-4 py-2 text-[11px] text-slate-500 flex justify-between">
              <span>Press <kbd className="kbd-badge">ESC</kbd> to exit</span>
              <span>NOVA Navigation Engine</span>
            </div>
          </div>
        </div>
      )}

      <GoogleLoginModal />
    </div>
  );
}
