import { useEffect } from 'react';
import { ShieldCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { buildGoogleLoginStartUrl, useAuth } from '../../context/AuthContext';
import { sanitizeReturnTo } from '../../lib/navigation';

export function LoginPage() {
  const { authenticated } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const safeReturnTo = sanitizeReturnTo(searchParams.get('returnTo'), '/projects');
  const oauthError = searchParams.get('error');

  useEffect(() => {
    if (authenticated) {
      navigate(safeReturnTo, { replace: true });
    }
  }, [authenticated, navigate, safeReturnTo]);

  return (
    <div className="mx-auto max-w-md py-12">
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-xl">
        <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-bold text-white">Sign in to NOVA</h1>
        <p className="mt-2 text-sm text-slate-300">
          Authenticate with Google to create Projects, issue NOVA Project API Keys, and manage
          provider credentials in your isolated workspace.
        </p>

        {oauthError && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            Google sign-in was canceled or could not be completed. Please try again.
          </div>
        )}

        <a
          href={buildGoogleLoginStartUrl(safeReturnTo)}
          data-testid="login-page-google-btn"
          className="mt-6 inline-flex w-full items-center justify-center rounded-xl bg-white px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-slate-100"
        >
          Continue with Google
        </a>
      </div>
    </div>
  );
}
