import { useState } from 'react';
import { ArrowRight, Loader2, ShieldCheck, UserCheck, X } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import { buildGoogleLoginStartUrl, useAuth } from '../context/AuthContext';

export function GoogleLoginModal() {
  const { authPrompt, closeAuthModal, devLogin } = useAuth();
  const navigate = useNavigate();
  const [signingIn, setSigningIn] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  if (!authPrompt) {
    return null;
  }

  const loginUrl = buildGoogleLoginStartUrl(authPrompt.returnTo);

  const handleDevLogin = async () => {
    try {
      setSigningIn(true);
      setErrorMsg(null);
      const returnTo = authPrompt.returnTo;
      await devLogin();
      closeAuthModal();
      if (returnTo) {
        navigate(returnTo);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Sign-in failed');
    } finally {
      setSigningIn(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-labelledby="google-auth-modal-title"
    >
      <div className="relative w-full max-w-md rounded-2xl border border-slate-800 bg-slate-900 p-6 shadow-2xl">
        <button
          type="button"
          onClick={closeAuthModal}
          aria-label="Close sign in dialog"
          className="absolute right-4 top-4 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-slate-100"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="mb-4 inline-flex h-11 w-11 items-center justify-center rounded-xl bg-cyan-500/15 text-cyan-400">
          <ShieldCheck className="h-6 w-6" />
        </div>

        <h2 id="google-auth-modal-title" className="text-xl font-semibold text-white">
          Sign in with Google to continue
        </h2>
        <p className="mt-2 text-sm text-slate-300">
          Sign in to <span className="font-medium text-cyan-300">{authPrompt.actionLabel}</span>.
          After signing in, NOVA will automatically take you right back to continue.
        </p>

        {errorMsg && (
          <div className="mt-4 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-200">
            {errorMsg}
          </div>
        )}

        <div className="mt-4 rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs text-slate-400">
          <p className="font-medium text-slate-300">Minimal permissions only:</p>
          <p className="mt-1">
            NOVA requests only your email, display name, and avatar via Google OpenID Connect.
            We never request access to Gmail, Drive, or unrelated Google data.
          </p>
        </div>

        <div className="mt-6 flex flex-col gap-2.5">
          <a
            href={loginUrl}
            data-testid="google-signin-continue-btn"
            className="inline-flex w-full items-center justify-center gap-2.5 rounded-xl bg-white px-4 py-2.5 text-sm font-semibold text-slate-950 transition hover:bg-slate-100"
          >
            <span>Continue with Google</span>
          </a>

          {import.meta.env.DEV && (
            <button
              type="button"
              onClick={handleDevLogin}
              disabled={signingIn}
              data-testid="dev-signin-btn"
              className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-cyan-500/30 bg-cyan-500/10 px-4 py-2 text-xs font-semibold text-cyan-400 transition hover:bg-cyan-500/20 disabled:opacity-50"
            >
              {signingIn ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : (
                <UserCheck className="h-3.5 w-3.5" />
              )}
              <span>Continue as Local Dev User (Dev Only)</span>
              <ArrowRight className="ml-auto h-3.5 w-3.5" />
            </button>
          )}

          <button
            type="button"
            onClick={closeAuthModal}
            className="w-full rounded-xl border border-slate-700 px-4 py-2 text-sm font-medium text-slate-300 hover:bg-slate-800"
          >
            Continue exploring as Guest
          </button>
        </div>
      </div>
    </div>
  );
}
