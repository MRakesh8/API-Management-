import { Activity, ArrowRight, Compass, Cpu, KeyRound, Shield, Zap } from 'lucide-react';
import { Link, useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';

export function LandingPage() {
  const { requireAuthOrNavigate } = useAuth();
  const navigate = useNavigate();

  const handleCreateProject = () => {
    requireAuthOrNavigate(
      {
        returnTo: '/projects?action=create',
        actionLabel: 'create a new NOVA Project',
      },
      () => navigate('/projects?action=create'),
    );
  };

  return (
    <div className="space-y-16">
      <section className="relative overflow-hidden rounded-3xl border border-slate-800/80 bg-gradient-to-br from-slate-900 via-slate-950 to-indigo-950/40 p-8 sm:p-14">
        <div className="max-w-3xl space-y-6">
          <div className="inline-flex items-center gap-2 rounded-full border border-cyan-500/30 bg-cyan-500/10 px-3.5 py-1 text-xs font-medium text-cyan-300">
            <Zap className="h-3.5 w-3.5" />
            Intelligent Multi-Provider AI Gateway &amp; Hybrid Routing
          </div>

          <h1 className="text-4xl font-bold tracking-tight text-white sm:text-5xl">
            One unified AI gateway.{' '}
            <span className="bg-gradient-to-r from-cyan-400 to-indigo-400 bg-clip-text text-transparent">
              Zero single-key outages.
            </span>
          </h1>

          <p className="text-lg leading-relaxed text-slate-300">
            Organize provider API keys into resilient API Groups, continuously score key health from
            0 to 100, and automatically route OpenAI-compatible or Gemini-native requests across
            ranked credentials with Redis-atomic rotation and circuit breakers.
          </p>

          <div className="flex flex-wrap items-center gap-3 pt-2">
            <button
              type="button"
              onClick={handleCreateProject}
              data-testid="hero-create-project-btn"
              className="inline-flex items-center gap-2 rounded-xl bg-cyan-500 px-5 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400"
            >
              Create Project
              <ArrowRight className="h-4 w-4" />
            </button>

            <Link
              to="/explore"
              data-testid="hero-explore-btn"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-700 bg-slate-900/80 px-5 py-3 text-sm font-semibold text-white transition hover:bg-slate-800"
            >
              <Compass className="h-4 w-4 text-cyan-400" />
              Explore Public Dashboard
            </Link>

            <Link
              to="/docs"
              className="inline-flex items-center gap-2 rounded-xl border border-slate-800 px-5 py-3 text-sm font-medium text-slate-300 transition hover:border-slate-700 hover:text-white"
            >
              Read API Guides
            </Link>
          </div>
        </div>
      </section>

      <section className="grid gap-6 md:grid-cols-3">
        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
            <Cpu className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-semibold text-white">Hybrid Group &amp; Key Routing</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Select optimal Groups by health, capacity, priority, and weight—then atomically rotate
            across ranked credentials via Redis Lua without skipping beats.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-indigo-500/15 text-indigo-400">
            <Activity className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-semibold text-white">Active + Passive Health Scoring</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Real-time latency, success rate, 429 headroom, stability, and TTFT telemetry combine
            with non-blocking staggered probes to exclude failing keys immediately.
          </p>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
          <div className="mb-4 inline-flex h-10 w-10 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
            <Shield className="h-5 w-5" />
          </div>
          <h2 className="text-lg font-semibold text-white">Strict Tenant &amp; Key Isolation</h2>
          <p className="mt-2 text-sm leading-relaxed text-slate-400">
            Explore NOVA freely as a guest. Your personal Projects and encrypted provider keys stay
            strictly isolated behind Google OIDC, HttpOnly sessions, and PostgreSQL RLS.
          </p>
        </div>
      </section>

      <section className="flex flex-col items-start justify-between gap-6 rounded-2xl border border-slate-800 bg-slate-900/40 p-6 sm:flex-row sm:items-center">
        <div className="flex items-start gap-4">
          <div className="rounded-xl bg-slate-800 p-3 text-cyan-400">
            <KeyRound className="h-6 w-6" />
          </div>
          <div>
            <h3 className="text-base font-semibold text-white">
              Dual Gateway APIs, One NOVA Project Key
            </h3>
            <p className="mt-1 text-sm text-slate-400">
              Call <code className="text-cyan-300">/v1/chat/completions</code> or{' '}
              <code className="text-cyan-300">/v1beta/models/&#123;model&#125;:generateContent</code>{' '}
              from your apps independently of browser login sessions.
            </p>
          </div>
        </div>
        <Link
          to="/docs"
          className="shrink-0 rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-200 hover:bg-slate-800"
        >
          View Integration Docs
        </Link>
      </section>
    </div>
  );
}
