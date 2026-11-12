import { useEffect, useState } from 'react';
import { Activity, CheckCircle2, RefreshCw, XCircle } from 'lucide-react';
import { cpApi } from '../../lib/api';

interface ServiceHealth {
  status: string;
  db: string;
  redis: string;
  timestamp: string;
}

export function StatusPage() {
  const [cpHealth, setCpHealth] = useState<ServiceHealth | null>(null);
  const [gwHealth, setGwHealth] = useState<ServiceHealth | null>(null);
  const [loading, setLoading] = useState(true);

  const loadHealth = async () => {
    setLoading(true);
    const [cpRes, gwRes] = await Promise.allSettled([
      cpApi.getControlPlaneHealth(),
      cpApi.getGatewayHealth(),
    ]);
    setCpHealth(cpRes.status === 'fulfilled' ? cpRes.value : null);
    setGwHealth(gwRes.status === 'fulfilled' ? gwRes.value : null);
    setLoading(false);
  };

  useEffect(() => {
    void loadHealth();
  }, []);

  const renderCard = (title: string, data: ServiceHealth | null) => {
    const healthy = data?.status === 'ok';
    return (
      <div className="rounded-2xl border border-slate-800 bg-slate-900/60 p-6">
        <div className="flex items-center justify-between">
          <h2 className="text-lg font-semibold text-white">{title}</h2>
          {healthy ? (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-3 py-1 text-xs font-semibold text-emerald-300">
              <CheckCircle2 className="h-3.5 w-3.5" />
              Operational
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5 rounded-full bg-rose-500/15 px-3 py-1 text-xs font-semibold text-rose-300">
              <XCircle className="h-3.5 w-3.5" />
              {loading ? 'Checking...' : 'Unavailable'}
            </span>
          )}
        </div>
        {data && (
          <dl className="mt-4 grid grid-cols-2 gap-3 text-xs text-slate-300">
            <div className="rounded-xl bg-slate-950/70 p-3">
              <dt className="text-slate-400">PostgreSQL</dt>
              <dd className="mt-1 font-mono font-semibold uppercase text-white">{data.db}</dd>
            </div>
            <div className="rounded-xl bg-slate-950/70 p-3">
              <dt className="text-slate-400">Redis</dt>
              <dd className="mt-1 font-mono font-semibold uppercase text-white">{data.redis}</dd>
            </div>
          </dl>
        )}
      </div>
    );
  };

  return (
    <div className="mx-auto max-w-4xl space-y-6">
      <div className="flex items-center justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold text-white">
            <Activity className="h-6 w-6 text-cyan-400" />
            Platform Status
          </h1>
          <p className="mt-1 text-sm text-slate-400">
            Public health status for Control Plane and API Gateway services.
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadHealth()}
          className="inline-flex items-center gap-2 rounded-xl border border-slate-700 px-3.5 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
        >
          <RefreshCw className="h-3.5 w-3.5" />
          Refresh
        </button>
      </div>

      <div className="grid gap-6 md:grid-cols-2">
        {renderCard('Control Plane API', cpHealth)}
        {renderCard('AI API Gateway', gwHealth)}
      </div>
    </div>
  );
}
