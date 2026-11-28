import { useEffect, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  CheckCircle2,
  Info,
  Layers,
  ShieldAlert,
} from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { cpApi, type PublicOverviewResponse } from '../../lib/api';

export function PublicDashboardPage() {
  const { requireAuthOrNavigate } = useAuth();
  const navigate = useNavigate();
  const [data, setData] = useState<PublicOverviewResponse | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    cpApi
      .getPublicOverview()
      .then(setData)
      .catch((err: unknown) => {
        setError(err instanceof Error ? err.message : 'Unable to load public overview.');
      });
  }, []);

  const handleCreateOwnProject = () => {
    requireAuthOrNavigate(
      {
        returnTo: '/projects?action=create',
        actionLabel: 'create your own NOVA Project',
      },
      () => navigate('/projects?action=create'),
    );
  };

  return (
    <div className="space-y-8 py-2">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center border-b border-white/[0.08] pb-6">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-white flex items-center gap-2">
              <Layers className="h-6 w-6 text-cyan-400" />
              Public Platform Dashboard
            </h1>
            <span className="rounded-full border border-cyan-500/30 bg-cyan-500/10 px-2.5 py-0.5 text-xs font-mono font-semibold text-cyan-300">
              Interactive Preview
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-400">
            Explore how NOVA ranks provider credentials, updates weights in real-time, and calculates Group health.
          </p>
        </div>

        <button
          type="button"
          onClick={handleCreateOwnProject}
          data-testid="public-dash-create-project-btn"
          className="inline-flex items-center gap-2 rounded-xl bg-[#5B6E58] px-4 py-2.5 text-xs font-semibold text-[#E9EAD4] shadow-[0_0_15px_rgba(91,110,88,0.35)] border border-[#8A9A83]/30 transition hover:bg-[#6b8268] active:scale-[0.98]"
        >
          Create Your Project
          <ArrowRight className="h-4 w-4" />
        </button>
      </div>

      <div
        data-testid="public-demo-banner"
        className="flex items-start gap-3 rounded-2xl border border-cyan-500/30 bg-cyan-950/20 p-4 text-xs text-cyan-200"
      >
        <Info className="mt-0.5 h-4 w-4 shrink-0 text-cyan-400" />
        <div>
          <span className="font-semibold text-white">Public Demo &amp; Platform Preview:</span>{' '}
          {data?.banner ??
            'Showing clearly labeled sample data. No private user projects or credentials are exposed on public pages.'}
        </div>
      </div>

      {error && (
        <div className="flex items-center gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-4 text-xs text-rose-200">
          <AlertCircle className="h-4 w-4 shrink-0" />
          {error}
        </div>
      )}

      {data && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Sample Group Status
              </p>
              <p className="mt-2 flex items-center gap-2 text-2xl font-bold text-emerald-400">
                <CheckCircle2 className="h-5 w-5" />
                {data.demoGroupSnapshot.status}
              </p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Group Performance Score
              </p>
              <p className="mt-2 text-2xl font-bold text-white font-mono">
                {data.demoGroupSnapshot.groupScore} <span className="text-xs text-slate-500">/ 100</span>
              </p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Eligible Credentials
              </p>
              <p className="mt-2 text-2xl font-bold text-white font-mono">
                {data.demoGroupSnapshot.eligibleCount} / {data.demoGroupSnapshot.totalCount}
              </p>
            </div>
            <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-5">
              <p className="text-[10px] font-mono uppercase tracking-wider text-slate-400">
                Routing Policy
              </p>
              <p className="mt-2 text-xl font-bold text-cyan-400 font-mono">
                {data.gatewayStatus.routingPolicy}
              </p>
            </div>
          </div>

          <div className="grid gap-6 lg:grid-cols-3">
            <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-6 lg:col-span-2 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">
                  {data.demoGroupSnapshot.groupName} — Ranked Rotation Preview
                </h2>
                <p className="mt-1 text-xs text-slate-400">
                  Healthy credentials rotate via Redis atomic operations (Rank 1 &rarr; Rank 2 &rarr;
                  Rank 3). Circuit-open credentials are quarantined automatically.
                </p>
              </div>

              <div className="overflow-x-auto rounded-xl border border-white/[0.06] bg-[#121815]">
                <table className="w-full text-left text-xs">
                  <thead>
                    <tr className="border-b border-white/[0.08] bg-[#151c17] text-[11px] font-mono uppercase text-slate-400">
                      <th className="py-2.5 px-4">Rank</th>
                      <th className="py-2.5 px-4">Demo Credential</th>
                      <th className="py-2.5 px-4">Health Score</th>
                      <th className="py-2.5 px-4">Circuit</th>
                      <th className="py-2.5 px-4">p95 Latency</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/[0.06]">
                    {data.demoGroupSnapshot.credentials.map((cred) => (
                      <tr key={cred.alias} className="text-slate-200">
                        <td className="py-3 px-4 font-mono text-xs text-cyan-300 font-medium">
                          {cred.rank ? `#${cred.rank}` : 'EXCLUDED'}
                        </td>
                        <td className="py-3 px-4 font-medium text-white">{cred.alias}</td>
                        <td className="py-3 px-4 font-mono font-semibold">{cred.score.toFixed(1)}</td>
                        <td className="py-3 px-4">
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-mono font-medium ${
                              cred.circuit === 'CLOSED'
                                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/20'
                                : 'bg-rose-500/15 text-rose-300 border border-rose-500/20'
                            }`}
                          >
                            {cred.circuit === 'OPEN' && <ShieldAlert className="h-3 w-3" />}
                            {cred.circuit}
                          </span>
                        </td>
                        <td className="py-3 px-4 font-mono text-slate-400">
                          {cred.p95LatencyMs} ms
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="rounded-2xl border border-white/[0.08] bg-[#18201b] p-6 space-y-4">
              <div>
                <h2 className="text-base font-semibold text-white">Health Score Weights</h2>
                <p className="mt-1 text-xs text-slate-400">
                  Composite normalized credential score (0–100) before hard eligibility gates.
                </p>
              </div>

              <ul className="space-y-3 pt-2">
                {data.sampleHealthWeights.map((item) => (
                  <li key={item.metric} className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span className="text-slate-300">{item.metric}</span>
                      <span className="font-mono font-semibold text-cyan-300">{item.weightPercent}%</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                      <div
                        className="h-full rounded-full bg-gradient-to-r from-cyan-500 to-indigo-500"
                        style={{ width: `${item.weightPercent * 3}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
