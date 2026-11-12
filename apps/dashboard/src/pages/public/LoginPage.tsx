import { useEffect, useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck, UserCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useAuth } from '../../context/AuthContext';
import { sanitizeReturnTo } from '../../lib/navigation';

export function LoginPage() {
  const { authenticated, devLogin } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const safeReturnTo = sanitizeReturnTo(searchParams.get('returnTo'), '/projects');
  const oauthError = searchParams.get('error');

  useEffect(() => {
    if (authenticated) {
      navigate(safeReturnTo, { replace: true });
    }
  }, [authenticated, navigate, safeReturnTo]);

  const handleDevLogin = async () => {
    try {
      setSigningIn(true);
      setErrorMsg(null);
      await devLogin({ email: 'dev@nova.local', displayName: 'Local Developer' });
      navigate(safeReturnTo, { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="mx-auto max-w-md py-12">
      <div className="rounded-2xl border border-slate-800 bg-slate-900 p-8 shadow-xl">
        <div className="mb-4 inline-flex h-12 w-12 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
          <ShieldCheck className="h-6 w-6" />
        </div>
        <h1 className="text-2xl font-bold text-white">Sign in to NOVA</h1>
        <p className="mt-2 text-sm text-slate-300">
          Sign in to create Projects, issue NOVA Project API Keys, and manage
          provider credentials in your isolated workspace.
        </p>

        {oauthError && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            Google sign-in was canceled or could not be completed. Please try again.
          </div>
        )}

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="mt-6 flex flex-col gap-3">
          <button
            type="button"
            onClick={handleDevLogin}
            disabled={signingIn}
            data-testid="login-page-dev-btn"
            data-testid-google="login-page-google-btn"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-cyan-500 px-4 py-3 text-sm font-semibold text-slate-950 transition hover:bg-cyan-400 disabled:opacity-50"
          >
            {signingIn ? (
              <Loader2 className="h-4 w-4 animate-spin" />
            ) : (
              <UserCheck className="h-4 w-4" />
            )}
            <span>Sign in as Local Developer</span>
            <ArrowRight className="ml-auto h-4 w-4" />
          </button>
          <p className="text-center text-xs text-slate-400">
            Local Developer mode active. No external Google OAuth credentials required.
          </p>
        </div>
      </div>
    </div>
  );
}
