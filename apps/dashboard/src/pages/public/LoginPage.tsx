import { useEffect, useState } from 'react';
import { ArrowRight, Cpu, Loader2, Lock, UserCheck } from 'lucide-react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { buildGoogleLoginStartUrl, useAuth } from '../../context/AuthContext';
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
      await devLogin();
      navigate(safeReturnTo, { replace: true });
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div className="relative min-h-[75vh] flex items-center justify-center py-12 px-4">
      {/* Background ambient lighting */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute left-1/2 top-1/2 -z-10 h-[400px] w-[500px] -translate-x-1/2 -translate-y-1/2 bg-cyan-500/10 blur-[100px]"
      />

      <div className="w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#18201b] p-8 shadow-2xl backdrop-blur-xl">
        <div className="flex items-center gap-2.5 mb-6">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-cyan-500/20 to-indigo-600/30 border border-cyan-500/30 text-cyan-400 shadow-[0_0_15px_rgba(91, 110, 88,0.2)]">
            <Cpu className="h-5 w-5" />
          </div>
          <div>
            <h1 className="text-xl font-bold tracking-tight text-white">Sign in to NOVA</h1>
            <p className="text-[11px] font-mono text-cyan-300">Intelligent AI API Hub</p>
          </div>
        </div>

        <p className="text-xs leading-relaxed text-slate-400">
          Authenticate to manage your AI Gateway projects, issue scoped NOVA Project Keys, and securely store
          provider credentials in the encrypted vault.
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

        <div className="mt-6 space-y-3">
          <a
            href={buildGoogleLoginStartUrl(safeReturnTo)}
            data-testid="login-page-google-btn"
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-white px-4 py-3 text-xs font-semibold text-slate-950 transition-all hover:bg-slate-100 hover:shadow-lg active:scale-[0.98]"
          >
            <svg className="h-4 w-4" viewBox="0 0 24 24">
              <path
                fill="#4285F4"
                d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"
              />
              <path
                fill="#34A853"
                d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"
              />
              <path
                fill="#FBBC05"
                d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.06H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.94l2.85-2.22.81-.63z"
              />
              <path
                fill="#EA4335"
                d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.06l3.66 2.84c.87-2.6 3.3-4.52 6.16-4.52z"
              />
            </svg>
            Continue with Google
          </a>

          {import.meta.env.DEV && (
            <div className="pt-3 border-t border-white/[0.08]">
              <button
                type="button"
                onClick={handleDevLogin}
                disabled={signingIn}
                data-testid="login-page-dev-btn"
                className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2.5 text-xs font-semibold text-cyan-400 transition hover:bg-cyan-500/20 disabled:opacity-50"
              >
                {signingIn ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <UserCheck className="h-4 w-4" />
                )}
                <span>Continue as Local Dev User (Dev Only)</span>
                <ArrowRight className="ml-auto h-4 w-4" />
              </button>
            </div>
          )}
        </div>

        <div className="mt-8 border-t border-white/[0.06] pt-4 flex items-center justify-between text-[11px] text-slate-500">
          <span className="flex items-center gap-1">
            <Lock className="h-3 w-3 text-emerald-400" />
            AES-256-GCM Vault
          </span>
          <span>Zero-Secret Storage</span>
        </div>
      </div>
    </div>
  );
}
