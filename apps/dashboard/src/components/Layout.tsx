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
  MessageSquare,
  PanelLeftClose,
  PanelLeftOpen,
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
import { Link, NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom';
import { useAuth } from '../context/AuthContext';
import { useUiMode } from '../context/UiModeContext';
import { GoogleLoginModal } from './GoogleLoginModal';

const APP_ROUTES = [
  '/overview',
  '/projects',
  '/chat',
  '/playground',
  '/requests',
  '/usage',
  '/docs',
  '/status',
  '/settings',
];

export function Layout() {
  const { authenticated, user, openAuthModal, requireAuthOrNavigate, logout, refreshAuth } =
    useAuth();
  const { isSimple, isAdvanced, setMode } = useUiMode();
  const navigate = useNavigate();
  const location = useLocation();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [desktopSidebarOpen, setDesktopSidebarOpen] = useState(true);
  const [searchPaletteOpen, setSearchPaletteOpen] = useState(false);
  const [paletteQuery, setPaletteQuery] = useState('');

  const showAppSidebar =
    authenticated && APP_ROUTES.some((prefix) => location.pathname.startsWith(prefix));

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

  const topNavLinkClass = ({ isActive }: { isActive: boolean }) =>
    `inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[13px] font-medium transition-colors ${
      isActive
        ? 'bg-[#E8F0FE] text-[#1967D2] font-semibold'
        : 'text-[#5F6368] hover:bg-[#F1F3F4] hover:text-[#202124]'
    }`;

  const sidebarLinkClass = ({ isActive }: { isActive: boolean }) =>
    `flex items-center gap-3 rounded-full px-3.5 py-2 text-[13px] transition-colors ${
      isActive
        ? 'bg-[#E8F0FE] text-[#1967D2] font-semibold'
        : 'text-[#3C4043] font-medium hover:bg-[#F1F3F4] hover:text-[#202124]'
    }`;

  const quickJump = (path: string) => {
    setSearchPaletteOpen(false);
    setPaletteQuery('');
    navigate(path);
  };

  const paletteItems = [
    { path: '/overview', label: 'Gateway Overview', desc: 'Project health & metrics', icon: LayoutDashboard, color: 'text-[#1A73E8]' },
    { path: '/projects', label: 'My Projects & Keys', desc: 'Manage API keys & pools', icon: FolderKanban, color: 'text-[#1A73E8]' },
    { path: '/chat', label: 'AI Chat Studio', desc: 'Multi-model chat interface', icon: MessageSquare, color: 'text-[#1E8E3E]' },
    { path: '/playground', label: 'Interactive Playground', desc: 'Test prompts & streaming', icon: Play, color: 'text-[#1A73E8]' },
    { path: '/requests', label: 'Gateway Request Logs', desc: 'Execution & failover telemetry', icon: Terminal, color: 'text-[#1E8E3E]' },
    { path: '/usage', label: 'Usage & Analytics', desc: 'Token & latency breakdowns', icon: BarChart3, color: 'text-[#E37400]' },
    { path: '/docs', label: 'API Documentation & SDKs', desc: 'cURL, Node.js, Python guides', icon: BookOpen, color: 'text-[#5F6368]' },
    { path: '/status', label: 'Platform Health Status', desc: 'Provider circuit breakers', icon: Activity, color: 'text-[#D93025]' },
  ].filter(
    (item) =>
      !paletteQuery.trim() ||
      item.label.toLowerCase().includes(paletteQuery.toLowerCase()) ||
      item.desc.toLowerCase().includes(paletteQuery.toLowerCase()),
  );

  return (
    <div className="min-h-screen bg-[#F8F9FA] text-[#202124] flex flex-col font-sans">
      {/* Google-Style Top App Bar */}
      <header className="sticky top-0 z-40 h-16 border-b border-[#DADCE0] bg-white px-4 sm:px-6 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3 sm:gap-5 min-w-0">
          <button
            type="button"
            onClick={() => setMobileMenuOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            aria-expanded={mobileMenuOpen}
            className="rounded-full p-2 text-[#5F6368] hover:bg-[#F1F3F4] md:hidden"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>

          {showAppSidebar && (
            <button
              type="button"
              onClick={() => setDesktopSidebarOpen((v) => !v)}
              aria-label={desktopSidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              aria-expanded={desktopSidebarOpen}
              title={desktopSidebarOpen ? 'Hide sidebar' : 'Show sidebar'}
              data-testid="desktop-sidebar-toggle"
              className="hidden md:inline-flex items-center justify-center rounded-lg p-2 text-[#5F6368] hover:bg-[#F1F3F4] hover:text-[#202124] transition-colors"
            >
              {desktopSidebarOpen ? (
                <PanelLeftClose className="h-5 w-5" />
              ) : (
                <PanelLeftOpen className="h-5 w-5" />
              )}
            </button>
          )}

          {/* Brand Logo */}
          <Link to="/" className="group flex items-center gap-2.5 shrink-0">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#E8F0FE] text-[#1A73E8] transition-colors group-hover:bg-[#D2E3FC]">
              <Cpu className="h-5 w-5" />
            </div>
            <div className="flex items-baseline gap-1.5">
              <span className="font-display text-lg font-semibold tracking-tight text-[#202124]">
                NOVA
              </span>
              <span className="text-sm font-medium text-[#5F6368]">API Hub</span>
            </div>
          </Link>

          {/* Top Navigation for Public / Unauthenticated or Non-Sidebar views */}
          {!showAppSidebar && (
            <nav className="hidden items-center gap-1 md:flex ml-2">
              {authenticated ? (
                <>
                  <NavLink to="/overview" className={topNavLinkClass}>
                    Console
                  </NavLink>
                  <NavLink to="/projects" className={topNavLinkClass}>
                    Projects
                  </NavLink>
                  <NavLink to="/docs" className={topNavLinkClass}>
                    Docs
                  </NavLink>
                  <NavLink to="/status" className={topNavLinkClass}>
                    Status
                  </NavLink>
                </>
              ) : (
                <>
                  <NavLink to="/explore" className={topNavLinkClass}>
                    <Compass className="h-4 w-4" />
                    Explore
                  </NavLink>
                  <NavLink to="/docs" className={topNavLinkClass}>
                    <BookOpen className="h-4 w-4" />
                    Docs
                  </NavLink>
                  <NavLink to="/status" className={topNavLinkClass}>
                    <Activity className="h-4 w-4" />
                    Status
                  </NavLink>
                </>
              )}
            </nav>
          )}
        </div>

        {/* Google-style Pill Search Trigger */}
        <div className="hidden lg:flex flex-1 min-w-[180px] max-w-md mx-2">
          <button
            type="button"
            onClick={() => setSearchPaletteOpen(true)}
            className="flex h-9 w-full items-center justify-between gap-2 rounded-full bg-[#F1F3F4] px-3.5 text-[13px] text-[#5F6368] hover:bg-[#E8EAED] transition-colors border border-transparent focus:border-[#1A73E8] whitespace-nowrap overflow-hidden"
            title="Quick Jump (⌘K / Ctrl+K)"
          >
            <span className="flex items-center gap-2 min-w-0">
              <Search className="h-4 w-4 shrink-0 text-[#5F6368]" />
              <span className="truncate">Search projects, tools, or docs...</span>
            </span>
            <kbd className="kbd-badge shrink-0 bg-white/80">⌘K</kbd>
          </button>
        </div>

        {/* Right Controls */}
        <div className="flex items-center gap-2.5 shrink-0">
          {authenticated && (
            <div className="hidden sm:flex items-center rounded-full bg-[#F1F3F4] p-0.5 text-xs font-medium border border-[#E8EAED]">
              <button
                type="button"
                onClick={() => setMode('simple')}
                data-testid="mode-toggle-simple"
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-all ${
                  isSimple
                    ? 'bg-white text-[#1A73E8] font-semibold shadow-xs'
                    : 'text-[#5F6368] hover:text-[#202124]'
                }`}
                title="Simple Mode: Guided 4-step workflow, hidden routing complexity"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Simple
              </button>
              <button
                type="button"
                onClick={() => setMode('advanced')}
                data-testid="mode-toggle-advanced"
                className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1 transition-all ${
                  isAdvanced
                    ? 'bg-white text-[#1A73E8] font-semibold shadow-xs'
                    : 'text-[#5F6368] hover:text-[#202124]'
                }`}
                title="Advanced Mode: Exposes API Groups, priority pools, weights, and detailed routing"
              >
                <Sliders className="h-3.5 w-3.5" />
                Advanced
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={handleCreateProjectClick}
            data-testid="nav-create-project-btn"
            className="inline-flex items-center gap-1.5 rounded-full bg-[#1A73E8] px-4 py-2 text-[13px] font-medium text-white transition-colors hover:bg-[#1765CC] shadow-xs active:scale-[0.99]"
          >
            <Plus className="h-4 w-4" />
            <span className="hidden sm:inline">New Project</span>
            <span className="sm:hidden">New</span>
          </button>

          {authenticated && user ? (
            <div className="flex items-center gap-1.5">
              <Link
                to="/settings"
                className="inline-flex items-center gap-2 rounded-full border border-[#DADCE0] bg-white pl-1.5 pr-3 py-1 text-[13px] text-[#3C4043] hover:bg-[#F8F9FA] transition-colors"
                title="Account Settings"
              >
                {user.avatarUrl ? (
                  <img
                    src={user.avatarUrl}
                    alt={user.displayName}
                    className="h-6 w-6 rounded-full"
                  />
                ) : (
                  <div className="flex h-6 w-6 items-center justify-center rounded-full bg-[#E8F0FE] text-[#1A73E8] text-xs font-semibold">
                    {user.displayName.charAt(0).toUpperCase()}
                  </div>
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
                className="rounded-full p-2 text-[#5F6368] hover:bg-[#F1F3F4] hover:text-[#D93025] transition-colors"
              >
                <LogOut className="h-4 w-4" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openAuthModal({ returnTo: '/projects', actionLabel: 'access your NOVA workspace' })}
              data-testid="nav-signin-btn"
              className="rounded-full border border-[#DADCE0] bg-white px-4 py-2 text-[13px] font-medium text-[#1A73E8] transition-colors hover:bg-[#F8F9FA] hover:border-[#AECBFA]"
            >
              Sign in
            </button>
          )}
        </div>
      </header>

      {/* Mobile Navigation Drawer */}
      {mobileMenuOpen && (
        <nav className="flex flex-col gap-1 border-b border-[#DADCE0] bg-white px-4 py-3 md:hidden">
          {authenticated ? (
            <>
              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368] px-3 pt-1 pb-1">
                Console
              </div>
              <NavLink to="/overview" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <LayoutDashboard className="h-4 w-4" />
                Overview
              </NavLink>
              <NavLink to="/projects" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <FolderKanban className="h-4 w-4" />
                Projects
              </NavLink>
              <NavLink to="/chat" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <MessageSquare className="h-4 w-4" />
                AI Chat
              </NavLink>

              <div className="text-[11px] font-semibold uppercase tracking-wider text-[#5F6368] px-3 pt-3 pb-1 border-t border-[#E8EAED] mt-1">
                Developer Tools
              </div>
              <NavLink to="/playground" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Play className="h-4 w-4" />
                Playground
              </NavLink>
              <NavLink to="/requests" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Terminal className="h-4 w-4" />
                Requests
              </NavLink>
              <NavLink to="/usage" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <BarChart3 className="h-4 w-4" />
                Usage &amp; Analytics
              </NavLink>
              <NavLink to="/docs" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <BookOpen className="h-4 w-4" />
                API Documentation
              </NavLink>
              <NavLink to="/status" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Activity className="h-4 w-4" />
                System Status
              </NavLink>
              <NavLink to="/settings" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Settings className="h-4 w-4" />
                Settings
              </NavLink>

              <div className="mt-2 flex items-center justify-between rounded-xl border border-[#DADCE0] bg-[#F8F9FA] p-2.5 text-xs">
                <span className="text-[#5F6368] font-medium">Console Mode:</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => setMode('simple')}
                    className={`px-2.5 py-1 rounded-full ${isSimple ? 'bg-[#E8F0FE] text-[#1967D2] font-semibold' : 'text-[#5F6368]'}`}
                  >
                    Simple
                  </button>
                  <button
                    type="button"
                    onClick={() => setMode('advanced')}
                    className={`px-2.5 py-1 rounded-full ${isAdvanced ? 'bg-[#E8F0FE] text-[#1967D2] font-semibold' : 'text-[#5F6368]'}`}
                  >
                    Advanced
                  </button>
                </div>
              </div>
            </>
          ) : (
            <>
              <NavLink to="/" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Cpu className="h-4 w-4" />
                Home
              </NavLink>
              <NavLink to="/explore" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Compass className="h-4 w-4" />
                Explore
              </NavLink>
              <NavLink to="/docs" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <BookOpen className="h-4 w-4" />
                API Docs
              </NavLink>
              <NavLink to="/status" onClick={() => setMobileMenuOpen(false)} className={sidebarLinkClass}>
                <Activity className="h-4 w-4" />
                Status
              </NavLink>
            </>
          )}
        </nav>
      )}

      {/* Body: Google Cloud / AI Studio Console Shell vs Public Page Container */}
      {showAppSidebar ? (
        <div className="flex flex-1 min-h-0">
          {/* Left Navigation Rail (Desktop) */}
          {desktopSidebarOpen && (
            <aside className="hidden md:flex w-60 shrink-0 flex-col justify-between border-r border-[#DADCE0] bg-white px-3 py-4">
            <div className="space-y-6">
              <div>
                <div className="px-3.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]">
                  Workspace
                </div>
                <div className="space-y-0.5">
                  <NavLink to="/overview" className={sidebarLinkClass}>
                    <LayoutDashboard className="h-4 w-4" />
                    Overview
                  </NavLink>
                  <NavLink to="/projects" className={sidebarLinkClass}>
                    <FolderKanban className="h-4 w-4" />
                    Projects
                  </NavLink>
                  <NavLink to="/chat" className={sidebarLinkClass}>
                    <MessageSquare className="h-4 w-4" />
                    AI Chat
                  </NavLink>
                </div>
              </div>

              <div>
                <div className="px-3.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]">
                  Developer Tools
                </div>
                <div className="space-y-0.5">
                  <NavLink to="/playground" className={sidebarLinkClass}>
                    <Play className="h-4 w-4" />
                    Playground
                  </NavLink>
                  <NavLink to="/requests" className={sidebarLinkClass}>
                    <Terminal className="h-4 w-4" />
                    Gateway Requests
                  </NavLink>
                  <NavLink to="/usage" className={sidebarLinkClass}>
                    <BarChart3 className="h-4 w-4" />
                    Usage &amp; Analytics
                  </NavLink>
                </div>
              </div>

              <div>
                <div className="px-3.5 pb-1.5 text-[11px] font-semibold uppercase tracking-wider text-[#5F6368]">
                  Platform
                </div>
                <div className="space-y-0.5">
                  <NavLink to="/docs" className={sidebarLinkClass}>
                    <BookOpen className="h-4 w-4" />
                    API Docs
                  </NavLink>
                  <NavLink to="/status" className={sidebarLinkClass}>
                    <Activity className="h-4 w-4" />
                    System Status
                  </NavLink>
                  <NavLink to="/settings" className={sidebarLinkClass}>
                    <Settings className="h-4 w-4" />
                    Settings
                  </NavLink>
                </div>
              </div>
            </div>

            <div className="rounded-2xl border border-[#E8EAED] bg-[#F8F9FA] p-3 text-xs">
              <div className="flex items-center gap-2 font-medium text-[#202124]">
                <span className="h-2 w-2 rounded-full bg-[#34A853]" />
                Gateway Edge v2.4
              </div>
              <p className="mt-1 text-[11px] text-[#5F6368]">
                99.995% SLA &bull; AES-256-GCM Vault
              </p>
            </div>
          </aside>
          )}

          {/* Main Console Content */}
          <main className="flex-1 min-w-0 px-4 py-6 sm:px-8 lg:px-10 max-w-screen-2xl mx-auto">
            <Outlet />
          </main>
        </div>
      ) : (
        <>
          <main className="mx-auto w-full max-w-screen-xl flex-1 px-4 py-8 sm:px-6 lg:px-8">
            <Outlet />
          </main>

          {/* Clean Google-Style Footer */}
          <footer className="mt-auto border-t border-[#DADCE0] bg-white text-[#5F6368]">
            <div className="mx-auto w-full max-w-screen-xl px-4 py-12 sm:px-6 lg:px-8">
              <div className="grid grid-cols-2 gap-8 md:grid-cols-4 lg:grid-cols-5">
                <div className="col-span-2">
                  <div className="flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#E8F0FE] text-[#1A73E8]">
                      <Cpu className="h-4 w-4" />
                    </div>
                    <span className="font-display text-base font-semibold text-[#202124] tracking-tight">
                      NOVA AI API HUB
                    </span>
                  </div>
                  <p className="mt-3 max-w-sm text-xs leading-relaxed text-[#5F6368]">
                    High-availability AI Gateway engineered for production systems. Multi-provider load
                    balancing, zero-secret envelope encryption, and instantaneous automated failover.
                  </p>
                  <div className="mt-4 flex items-center gap-2 text-xs font-mono text-[#5F6368]">
                    <span className="h-2 w-2 rounded-full bg-[#34A853]" />
                    <span>All gateway nodes operational &bull; v2.4.2</span>
                  </div>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202124]">
                    Product
                  </h3>
                  <ul className="mt-3 space-y-2.5 text-xs">
                    <li>
                      <Link to="/playground" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        Interactive Playground
                      </Link>
                    </li>
                    <li>
                      <Link to="/requests" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        Gateway Telemetry
                      </Link>
                    </li>
                    <li>
                      <Link to="/usage" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        Token Accounting
                      </Link>
                    </li>
                    <li>
                      <Link to="/projects" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        Project Management
                      </Link>
                    </li>
                  </ul>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202124]">
                    Developers
                  </h3>
                  <ul className="mt-3 space-y-2.5 text-xs">
                    <li>
                      <Link to="/docs" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        API Documentation
                      </Link>
                    </li>
                    <li>
                      <Link to="/explore" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        Public Dashboard
                      </Link>
                    </li>
                    <li>
                      <Link to="/status" className="text-[#5F6368] hover:text-[#1A73E8] transition-colors">
                        Platform Status
                      </Link>
                    </li>
                    <li>
                      <span className="text-[#80868B]">OpenAI &amp; Gemini Native SDKs</span>
                    </li>
                  </ul>
                </div>

                <div>
                  <h3 className="text-xs font-semibold uppercase tracking-wider text-[#202124]">
                    Security &amp; Arch
                  </h3>
                  <ul className="mt-3 space-y-2.5 text-xs">
                    <li className="flex items-center gap-1.5 text-[#3C4043]">
                      <Shield className="h-3.5 w-3.5 text-[#1E8E3E]" />
                      AES-256-GCM Envelope
                    </li>
                    <li className="text-[#5F6368]">Zero Secret Exposure</li>
                    <li className="text-[#5F6368]">Circuit Breaker Protection</li>
                    <li className="text-[#5F6368]">Isolated Tenant Keyrings</li>
                  </ul>
                </div>
              </div>

              <div className="mt-10 border-t border-[#E8EAED] pt-6 flex flex-col sm:flex-row items-center justify-between gap-4 text-xs text-[#5F6368]">
                <div>
                  &copy; {new Date().getFullYear()} NOVA AI API HUB. Designed for resilient AI workloads.
                </div>
                <div className="flex items-center gap-4 font-mono text-[11px]">
                  <span>PostgreSQL RLS</span>
                  <span>&bull;</span>
                  <span>Redis 7 Cluster</span>
                  <span>&bull;</span>
                  <span>Node 20+ Runtime</span>
                </div>
              </div>
            </div>
          </footer>
        </>
      )}

      {/* ⌘K Command Palette Modal */}
      {searchPaletteOpen && (
        <div className="fixed inset-0 z-50 flex items-start justify-center pt-24 px-4 bg-[#202124]/40 backdrop-blur-[2px]">
          <div className="w-full max-w-lg rounded-2xl border border-[#DADCE0] bg-white shadow-2xl overflow-hidden">
            <div className="flex items-center border-b border-[#E8EAED] px-4 py-3.5">
              <Search className="h-4 w-4 text-[#5F6368] mr-3" />
              <input
                type="text"
                autoFocus
                value={paletteQuery}
                onChange={(e) => setPaletteQuery(e.target.value)}
                placeholder="Search pages, tools, or documentation..."
                className="w-full bg-transparent text-sm text-[#202124] placeholder-[#80868B] focus:outline-none"
              />
              <button
                type="button"
                onClick={() => setSearchPaletteOpen(false)}
                className="rounded-full p-1 text-[#5F6368] hover:bg-[#F1F3F4]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="p-2 space-y-0.5 max-h-80 overflow-y-auto">
              {paletteItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => quickJump(item.path)}
                    className="flex w-full items-center justify-between rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-[#F1F3F4]"
                  >
                    <span className="flex items-center gap-3">
                      <Icon className={`h-4 w-4 ${item.color}`} />
                      <span>
                        <span className="block text-[13px] font-medium text-[#202124]">{item.label}</span>
                        <span className="block text-[11px] text-[#5F6368]">{item.desc}</span>
                      </span>
                    </span>
                    <span className="font-mono text-[10px] text-[#5F6368]">Jump</span>
                  </button>
                );
              })}
              {paletteItems.length === 0 && (
                <div className="py-6 text-center text-xs text-[#5F6368]">
                  No matching pages found.
                </div>
              )}
            </div>
            <div className="border-t border-[#E8EAED] bg-[#F8F9FA] px-4 py-2 text-[11px] text-[#5F6368] flex justify-between">
              <span>Press <kbd className="kbd-badge">ESC</kbd> to close</span>
              <span>NOVA Console Search</span>
            </div>
          </div>
        </div>
      )}

      <GoogleLoginModal />
    </div>
  );
}
